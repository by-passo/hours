import { defineConfig } from "vite-plus";
import { fileURLToPath } from "node:url";
import { localApiOrigin } from "./server/local-origin.ts";
import { supabaseApi } from "./server/supabase.ts";
import { localWorkspace } from "../../packages/contracts/local.ts";
import { qwikClient } from "../../packages/ui/build.ts";

export default defineConfig({
  ...qwikClient,
  build: {
    rolldownOptions: {
      input: ["index.html", "landing.html", "privacy.html", "privacy/pt-br.html"].map((name) =>
        fileURLToPath(new URL(name, import.meta.url))
      )
    }
  },
  // Let the API respond to extension preflights, not Vite's general CORS handler.
  server: { host: localWorkspace.hostname, port: Number(localWorkspace.port), strictPort: true, cors: false },
  plugins: [
    ...qwikClient.plugins,
    {
      name: "hours-public-pages",
      transformIndexHtml(_, { path }) {
        if (!process.env.HOURS_DOMAIN) return;
        const policy = path === "/privacy.html" || path === "/privacy/pt-br.html";
        if (path !== "/landing.html" && !policy) return;
        const origin = `https://${process.env.HOURS_DOMAIN}`;
        const href = origin + (policy ? path.slice(0, -".html".length) : "/");
        return [
          { tag: "link", attrs: { rel: "canonical", href } },
          { tag: "meta", attrs: { property: "og:url", content: href } },
          ...(policy
            ? [
                { tag: "link", attrs: { rel: "alternate", hreflang: "en", href: origin + "/privacy" } },
                { tag: "link", attrs: { rel: "alternate", hreflang: "pt-BR", href: origin + "/privacy/pt-br" } }
              ]
            : [])
        ];
      }
    },
    {
      name: "hours-local-only",
      configureServer(server) {
        const { HOURS_DATABASE_URL, VITE_SUPABASE_URL, VITE_SUPABASE_PUBLISHABLE_KEY } = process.env;
        if (
          !HOURS_DATABASE_URL ||
          !VITE_SUPABASE_URL ||
          !VITE_SUPABASE_PUBLISHABLE_KEY ||
          new URL(HOURS_DATABASE_URL).hostname !== localWorkspace.hostname ||
          new URL(VITE_SUPABASE_URL).hostname !== localWorkspace.hostname
        ) {
          throw new Error("Run `pnpm dev` to start the workspace with local Supabase.");
        }
        const env = {
          DATABASE_URL: HOURS_DATABASE_URL,
          SUPABASE_URL: VITE_SUPABASE_URL,
          SUPABASE_PUBLISHABLE_KEY: VITE_SUPABASE_PUBLISHABLE_KEY,
          MCP_CLIENTS: process.env.MCP_CLIENTS
        };
        // Only the loopback Vite server can supply an owner without Supabase Auth.
        const user =
          process.env.VITE_LOCAL_AUTH === "1"
            ? undefined
            : async () => ({ id: "00000000-0000-4000-8000-000000000001" });
        server.middlewares.use(async (req, res, next) => {
          // Keep the shared loopback owner in the workspace. Email mode mirrors the hosted front door.
          if (!user && req.url?.split("?")[0] === "/") req.url = "/landing.html";
          if (!req.url || !/^\/(api\/|mcp$|token$|\.well-known\/)/.test(req.url)) return next();
          try {
            const origin = localApiOrigin(req);
            if (!origin) {
              res.writeHead(403, { "Content-Type": "application/json" });
              res.end(JSON.stringify({ error: `Open the local workspace at ${localWorkspace.origin}.` }));
              return;
            }
            const chunks: Buffer[] = [];
            for await (const chunk of req) chunks.push(chunk);
            const request = new Request(origin + req.url, {
              method: req.method,
              headers: req.headers as HeadersInit,
              body: chunks.length ? Buffer.concat(chunks) : undefined
            });
            const response = await supabaseApi(request, { ...env, ORIGIN: origin }, { ssl: false, user });
            res.writeHead(response.status, Object.fromEntries(response.headers)).end(await response.text());
          } catch (err) {
            next(err);
          }
        });
      }
    }
  ]
});
