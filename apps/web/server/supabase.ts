import postgres from "postgres";
import { api, headers, type Config } from "./api.ts";
import type { Database, Query } from "./service.ts";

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
  const connect = async <T>(run: (sql: postgres.Sql) => Promise<T>) => {
    const sql = postgres(env.DATABASE_URL, { max: 1, prepare: false, ssl });
    try {
      return await run(sql);
    } finally {
      await sql.end();
    }
  };
  const db: Database = (fn) =>
    connect(async (sql) => {
      const result = await sql.begin(async (tx) => ({
        value: await fn(async (text, args) => Array.from(await tx.unsafe(text, args ?? [])))
      }));
      return result.value;
    });
  const statement: Query = (text, args) => connect(async (sql) => Array.from(await sql.unsafe(text, args ?? [])));
  return headers(req, await api(req, db, config, statement));
}
