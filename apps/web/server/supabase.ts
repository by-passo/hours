import postgres from "postgres";
import { api, headers, type Config } from "./api.ts";
import type { Database } from "./service.ts";

export interface SupabaseEnv {
  DATABASE_URL: string;
  SUPABASE_URL: string;
  SUPABASE_PUBLISHABLE_KEY: string;
  ORIGIN: string;
  MCP_CLIENTS?: string;
}

export async function supabaseApi(
  req: Request,
  env: SupabaseEnv,
  { ssl = "verify-full", user }: { ssl?: "verify-full" | false; user?: Config["user"] } = {}
) {
  if (req.method === "OPTIONS") return headers(req, new Response(null, { status: 204 }));
  const config: Config = {
    origin: env.ORIGIN,
    clients: JSON.parse(env.MCP_CLIENTS ?? "{}"),
    user:
      user ??
      (async (token) => {
        if (!token) return null;
        const res = await fetch(env.SUPABASE_URL + "/auth/v1/user", {
          headers: { apikey: env.SUPABASE_PUBLISHABLE_KEY, Authorization: `Bearer ${token}` }
        });
        if (!res.ok) return null;
        const { id, email } = (await res.json()) as { id: string; email?: string };
        return { id, email };
      })
  };
  const db: Database = async (fn) => {
    const sql = postgres(env.DATABASE_URL, { max: 1, prepare: false, ssl });
    try {
      const result = await sql.begin(async (tx) => ({
        value: await fn(async (text, args) => Array.from(await tx.unsafe(text, args ?? [])))
      }));
      return result.value;
    } finally {
      await sql.end();
    }
  };
  return headers(req, await api(req, db, config));
}
