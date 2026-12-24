import { z } from "zod";
import { databaseMatchesProject, type Target } from "./targets.ts";

export async function ensureHyperdrive(target: Target, env: NodeJS.ProcessEnv, request = fetch) {
  const account = z
    .string()
    .regex(/^[a-f0-9]{32}$/)
    .parse(env.CLOUDFLARE_ACCOUNT_ID);
  const ca = z.uuid().parse(env.SUPABASE_CA_ID);
  const project = z
    .string()
    .regex(/^[a-z]{20}$/)
    .parse(env.SUPABASE_PROJECT_REF);
  const url = env.DATABASE_URL ?? "";
  if (!env.CLOUDFLARE_API_TOKEN || !databaseMatchesProject(url, project) || !new URL(url).password)
    throw new Error("Missing Cloudflare token or mismatched database credentials.");

  const name = `passo-hours-${target}`;
  // Hyperdrive pools connections itself. Never chain it through the transaction pooler.
  const host = `db.${project}.supabase.co`;
  const endpoint = `https://api.cloudflare.com/client/v4/accounts/${account}/hyperdrive/configs`;
  const call = async (body?: object) => {
    const response = await request(endpoint, {
      method: body ? "POST" : "GET",
      redirect: "error",
      headers: { Authorization: `Bearer ${env.CLOUDFLARE_API_TOKEN}`, "Content-Type": "application/json" },
      body: JSON.stringify(body)
    });
    // Never log the response body: provider errors can include connection details.
    if (!response.ok)
      throw new Error(`Hyperdrive request failed (HTTP ${response.status}). Check Hyperdrive Edit and origin TLS.`);
    return response.json();
  };
  const list = z
    .object({
      result: z.array(z.looseObject({ name: z.string() })),
      result_info: z.object({ total_pages: z.number().max(1).optional() }).optional()
    })
    .parse(await call());
  const matches = list.result.filter((item) => item.name === name);
  if (matches.length > 1) throw new Error("Duplicate Hyperdrive configurations.");
  const config =
    matches[0] ??
    (
      await call({
        name,
        origin: {
          scheme: "postgres",
          host,
          port: 5432,
          database: "postgres",
          user: "postgres",
          password: decodeURIComponent(new URL(url).password)
        },
        origin_connection_limit: 5,
        caching: { disabled: true },
        mtls: { sslmode: "verify-full", ca_certificate_id: ca }
      })
    ).result;
  const verified = z
    .object({
      id: z.string().regex(/^[a-f0-9]{32}$/),
      name: z.literal(name),
      origin: z.object({
        host: z.literal(host),
        port: z.literal(5432),
        database: z.literal("postgres"),
        user: z.literal("postgres")
      }),
      caching: z.object({ disabled: z.literal(true) }),
      mtls: z.object({ sslmode: z.literal("verify-full"), ca_certificate_id: z.literal(ca) })
    })
    .safeParse(config);
  if (!verified.success) throw new Error("Hyperdrive origin, cache or TLS mismatch. Check the selected environment.");
  return verified.data.id;
}
