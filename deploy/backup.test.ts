import { expect, test, vi } from "vite-plus/test";
import { backup, poolerHost } from "./backup.ts";

const project = "abcdefghijklmnopqrst";
const preview = "uvwxyzabcdefghijklmn";
const env = {
  TARGET: "production",
  GITHUB_REF: "refs/heads/production",
  PRODUCTION_DOMAIN: "hours.example",
  PREVIEW_DOMAIN: "preview.hours.example",
  PRODUCTION_SUPABASE_PROJECT_REF: project,
  PRODUCTION_SUPABASE_URL: `https://${project}.supabase.co`,
  PREVIEW_SUPABASE_PROJECT_REF: preview,
  PREVIEW_SUPABASE_URL: `https://${preview}.supabase.co`,
  SUPABASE_PROJECT_REF: project,
  VITE_SUPABASE_URL: `https://${project}.supabase.co`,
  HOURS_DOMAIN: "hours.example",
  CLOUDFLARE_ACCOUNT_ID: "1".repeat(32),
  R2_BACKUP_TOKEN: "test-only",
  SUPABASE_DB_PASSWORD: "fixture"
};

const archive = Buffer.from("PGDMP\0synthetic");
const expected = Buffer.from("a".repeat(64) + "\n");
function bucket(options: { publicDev?: boolean; custom?: boolean; corrupt?: boolean; denied?: boolean } = {}) {
  let uploaded = "";
  const capture = vi.fn(async () => ({ archive, expected }));
  const restore = vi.fn((_file: Buffer) => expected);
  const request: typeof fetch = async (input, init) => {
    const url = input instanceof Request ? input.url : input.toString();
    expect(
      url.startsWith(
        `https://api.cloudflare.com/client/v4/accounts/${env.CLOUDFLARE_ACCOUNT_ID}/r2/buckets/passo-hours-production-backups/`
      )
    ).toBe(true);
    expect(init?.redirect).toBe("error");
    expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer test-only");
    if (options.denied) return new Response("sensitive provider details", { status: 403 });
    if (url.endsWith("/domains/managed"))
      return Response.json({ success: true, result: { enabled: !!options.publicDev } });
    if (url.endsWith("/domains/custom"))
      return Response.json({ success: true, result: { domains: options.custom ? [{}] : [] } });
    if (init?.method === "PUT") {
      expect(Buffer.from(await new Response(init.body).arrayBuffer())).toEqual(archive);
      uploaded = url;
      return Response.json({ success: true });
    }
    expect(url).toBe(uploaded);
    return new Response(options.corrupt ? "other data" : archive);
  };
  return { request, capture, restore };
}

test("a production backup must restore the exact bytes retrieved from private R2", async () => {
  const { request, capture, restore } = bucket();
  const key = await backup(env, request, capture, restore);
  expect(key).toMatch(/^hours-.*\.dump$/);
  expect(capture).toHaveBeenCalledOnce();
  expect(restore).toHaveBeenCalledWith(archive);
  expect(restore.mock.calls[0][0]).not.toBe(archive);
  expect(await backup(env, request, capture, restore)).not.toBe(key);
});

test("a public, inaccessible or wrong-environment destination fails before reading any records", async () => {
  for (const options of [{ publicDev: true }, { custom: true }, { denied: true }]) {
    const { request, capture, restore } = bucket(options);
    await expect(backup(env, request, capture, restore)).rejects.toThrow(
      "denied" in options ? /^R2 read failed \(HTTP 403\). Check bucket and token\.$/ : /no public domain/
    );
    expect(capture).not.toHaveBeenCalled();
  }
  const { request, capture, restore } = bucket();
  for (const changes of [{ TARGET: "preview" }, { GITHUB_REF: "refs/heads/main" }, { SUPABASE_PROJECT_REF: preview }]) {
    await expect(backup({ ...env, ...changes }, request, capture, restore)).rejects.toThrow();
  }
  expect(capture).not.toHaveBeenCalled();
});

test("corrupt downloads, failed restores and different data block the release", async () => {
  const { request, capture, restore } = bucket({ corrupt: true });
  await expect(backup(env, request, capture, restore)).rejects.toThrow(/differs/);
  expect(restore).not.toHaveBeenCalled();
  await expect(backup(env, bucket().request, capture, () => Buffer.from("mismatch"))).rejects.toThrow(
    /Restored records/
  );
  await expect(
    backup(env, bucket().request, capture, () => {
      throw new Error("restore failed");
    })
  ).rejects.toThrow(/restore failed/);
});

test("only the linked project's session pooler can receive the backup connection", () => {
  const url = `postgresql://postgres.${project}@aws-0-sa-east-1.pooler.supabase.com:5432/postgres`;
  expect(poolerHost(url, project)).toBe("aws-0-sa-east-1.pooler.supabase.com");
  for (const wrong of [
    url.replace(project, preview),
    url.replace(":5432", ":6543"),
    url.replace(".com", ".com.example")
  ]) {
    expect(() => poolerHost(wrong, project)).toThrow();
  }
});
