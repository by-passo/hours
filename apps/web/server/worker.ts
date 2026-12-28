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
    if (url.pathname === "/landing") return Response.redirect(env.ORIGIN + "/", 301);
    if (url.pathname === "/robots.txt") {
      return new Response("User-agent: *\nAllow: /\n", { headers: { "Content-Type": "text/plain" } });
    }
    if (/^\/(api\/|mcp$|token$|\.well-known\/)/.test(url.pathname)) {
      // The binding supplies a request-local connection. Hyperdrive verifies origin TLS.
      return supabaseApi(req, { ...env, DATABASE_URL: env.HYPERDRIVE.connectionString }, { ssl: false });
    }
    if (req.method !== "GET" && req.method !== "HEAD") return env.ASSETS.fetch(req);
    // Only the browser knows the owner's session. The public documents are identical for everyone.
    const asset = await env.ASSETS.fetch(url.pathname === "/" ? new Request(new URL("/landing", url), req) : req);
    if (!asset.headers.get("content-type")?.startsWith("text/html") && asset.status !== 304) return asset;
    const response = new Response(asset.body, asset);
    // Keep Cloudflare from injecting a measurement script or rewriting the privacy contact.
    response.headers.append("Cache-Control", "no-transform");
    if (env.INDEX_LANDING === "true" && ["/", "/privacy", "/privacy/pt-br"].includes(url.pathname))
      response.headers.delete("X-Robots-Tag");
    return response;
  }
};
