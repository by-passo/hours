import { expect, test } from "vite-plus/test";
import { ensureHyperdrive } from "./hyperdrive.ts";

const project = "abcdefghijklmnopqrst";
const settings = {
  SUPABASE_PROJECT_REF: project,
  DATABASE_URL: `postgres://postgres.${project}:example@aws-0-sa-east-1.pooler.supabase.com:6543/postgres`,
  CLOUDFLARE_ACCOUNT_ID: "a".repeat(32),
  CLOUDFLARE_API_TOKEN: "example",
  SUPABASE_CA_ID: "c21b3904-a9a5-4d15-964c-41bae9e6088c"
};

test("Hyperdrive verifies the direct project host and never caches grants", async () => {
  const id = "b".repeat(32);
  let config: Record<string, unknown> = {};
  await expect(
    ensureHyperdrive("preview", settings, async (_, init) => {
      if (init?.method !== "POST") return Response.json({ result: [] });
      if (typeof init.body !== "string") throw new Error("Expected JSON");
      config = { ...JSON.parse(init.body), id };
      return Response.json({ result: config });
    })
  ).resolves.toBe(id);
  expect(config).toMatchObject({
    origin: { host: `db.${project}.supabase.co`, port: 5432, user: "postgres" },
    mtls: { sslmode: "verify-full", ca_certificate_id: settings.SUPABASE_CA_ID },
    caching: { disabled: true }
  });
  const existing = (value: unknown) => async () => Response.json({ result: [value] });
  await expect(ensureHyperdrive("preview", settings, existing(config))).resolves.toBe(id);
  for (const change of [{ origin: { host: "other.example" } }, { caching: { disabled: false } }, { mtls: {} }]) {
    await expect(ensureHyperdrive("preview", settings, existing({ ...config, ...change }))).rejects.toThrow(/mismatch/);
  }
});
