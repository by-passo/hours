import { execFile } from "node:child_process";
import { parseEnv, promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";

const run = promisify(execFile);
const root = fileURLToPath(new URL("../../../../", import.meta.url));
const network = "passo-hours-local";

// The CLI otherwise publishes Postgres, Studio and Mailpit on all interfaces.
async function ensureNetwork(signal?: AbortSignal) {
  const option = "com.docker.network.bridge.host_binding_ipv4";
  const docker = (args: string[]) => run("docker", args, { signal });
  const { stdout } = await docker(["network", "ls", "--filter", `name=^${network}$`, "--format", "{{.Name}}"]);
  if (!stdout.trim()) {
    await docker([
      "network",
      "create",
      "--driver",
      "bridge",
      "--opt",
      `${option}=127.0.0.1`,
      "--label",
      "com.supabase.cli.project=passo-hours",
      network
    ]);
  }
  const binding = await docker(["network", "inspect", network, "--format", `{{index .Options "${option}"}}`]);
  if (binding.stdout.trim() !== "127.0.0.1") throw new Error(`Docker network ${network} must bind to 127.0.0.1.`);
}

async function supabase(args: string[], signal?: AbortSignal) {
  try {
    const { stdout } = await run(resolve(root, "node_modules/.bin/supabase"), args, {
      cwd: root,
      signal,
      maxBuffer: 16 * 1024 * 1024
    });
    return stdout;
  } catch {
    signal?.throwIfAborted();
    // The CLI's normal output can include database credentials and service keys.
    throw new Error(`Local Supabase failed. Run \`pnpm exec supabase ${args.join(" ")}\` locally for details.`);
  }
}

interface Startup {
  requireAuth?: boolean;
  signal?: AbortSignal;
  progress?: (title: string) => void;
}

export async function startSupabase({
  requireAuth = process.env.HOURS_LOCAL_AUTH === "1",
  signal,
  progress = console.log
}: Startup = {}) {
  progress("Checking Docker network");
  await ensureNetwork(signal);
  progress("Starting local Supabase");
  await supabase(["start", "--network-id", network], signal);
  progress("Applying local migrations");
  await supabase(["migration", "up"], signal);
  const { API_URL, PUBLISHABLE_KEY, DB_URL, MAILPIT_URL, STUDIO_URL } = parseEnv(
    await supabase(["status", "-o", "env"], signal)
  );
  if (!API_URL || !PUBLISHABLE_KEY || !DB_URL || !MAILPIT_URL || !STUDIO_URL) {
    throw new Error("Local Supabase is incomplete. Check `pnpm supabase:status`.");
  }
  return {
    studio: STUDIO_URL,
    env: {
      VITE_LOCAL_AUTH: requireAuth ? "1" : "0",
      VITE_SUPABASE_URL: API_URL,
      VITE_SUPABASE_PUBLISHABLE_KEY: PUBLISHABLE_KEY,
      VITE_MAILPIT_URL: MAILPIT_URL,
      HOURS_DATABASE_URL: DB_URL
    }
  };
}

export type Backend = Awaited<ReturnType<typeof startSupabase>>;
export async function stopSupabase() {
  await supabase(["stop"]);
}
