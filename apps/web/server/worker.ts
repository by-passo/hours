import { supabaseApi, type SupabaseEnv } from "./supabase.ts";

interface Env extends Omit<SupabaseEnv, "DATABASE_URL"> {
  INDEX_LANDING?: string;
  HYPERDRIVE: { connectionString: string };
  ASSETS: { fetch: (req: Request) => Promise<Response> };
}
export default {
  async fetch(req: Request, env: Env) {
    const url = new URL(req.url);
    if (url.origin !== env.ORIGIN) return new Response(null, { status: 403 });
    if (url.pathname === "/" && (req.method === "GET" || req.method === "HEAD")) {
      // The public document is identical for everyone. Only the browser knows about the owner's session.
      const asset = await env.ASSETS.fetch(new Request(new URL("/landing", url), req));
      const response = new Response(asset.body, asset);
      if (env.INDEX_LANDING === "true") response.headers.delete("X-Robots-Tag");
      return response;
    }
    if (url.pathname === "/landing") return Response.redirect(env.ORIGIN + "/", 301);
    if (url.pathname === "/robots.txt") {
      return new Response("User-agent: *\nAllow: /\n", { headers: { "Content-Type": "text/plain" } });
    }
    if (!/^\/(api\/|mcp$|token$|\.well-known\/)/.test(url.pathname)) return env.ASSETS.fetch(req);
    // The binding supplies a request-local connection. Hyperdrive verifies origin TLS.
    return supabaseApi(req, { ...env, DATABASE_URL: env.HYPERDRIVE.connectionString }, { ssl: false });
  }
};
