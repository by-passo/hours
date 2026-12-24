import { supabaseApi, type SupabaseEnv } from "./supabase.ts";

interface Env extends Omit<SupabaseEnv, "DATABASE_URL"> {
  HYPERDRIVE: { connectionString: string };
  ASSETS: { fetch: (req: Request) => Promise<Response> };
}
export default {
  async fetch(req: Request, env: Env) {
    const url = new URL(req.url);
    if (url.origin !== env.ORIGIN) return new Response(null, { status: 403 });
    if (!/^\/(api\/|mcp$|token$|\.well-known\/)/.test(url.pathname)) return env.ASSETS.fetch(req);
    // The binding supplies a request-local connection. Hyperdrive verifies origin TLS.
    return supabaseApi(req, { ...env, DATABASE_URL: env.HYPERDRIVE.connectionString }, { ssl: false });
  }
};
