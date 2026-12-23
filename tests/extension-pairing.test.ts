import { PGlite } from "@electric-sql/pglite";
import { readdir, readFile } from "node:fs/promises";
import { afterAll, beforeAll, expect, test } from "vite-plus/test";
import { api } from "../apps/web/server/api.ts";
import type { Database } from "../apps/web/server/service.ts";
import { digest } from "../packages/contracts/digest.ts";

const pg = new PGlite();
const db: Database = (fn) =>
  pg.transaction((tx) => fn(async (sql, args) => (await tx.query<Record<string, unknown>>(sql, args)).rows));
beforeAll(async () => {
  for (const file of (await readdir("supabase/migrations")).filter((name) => name.endsWith(".sql")).sort()) {
    await pg.exec(await readFile(`supabase/migrations/${file}`, "utf8"));
  }
});
afterAll(() => pg.close());

const origin = "https://hours.example";
const owner = crypto.randomUUID();
const post = (path: string, token: string, body: unknown, audience = origin) =>
  api(
    new Request(audience + path, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify(body)
    }),
    db,
    { origin: audience, clients: {}, user: async (value) => (value === owner ? { id: owner } : null) }
  );

test("only the initiating device can collect a scoped, approved connection and renew it until revoked", async () => {
  const device = crypto.randomUUID() + crypto.randomUUID();
  const challenge = await digest(device);
  const connect = { action: "approve_extension", input: { challenge } };
  const renew = { action: "renew_extension" };
  expect((await post("/api/extension", device, renew)).status).toBe(401);
  expect((await post("/api/member", "unsigned", connect)).status).toBe(401);
  const approval = await post("/api/member", owner, connect);
  expect(approval.status).toBe(200);
  expect(await approval.text()).not.toContain("token");
  expect((await post("/api/member", owner, connect)).status).toBe(400);
  expect((await post("/api/extension", challenge, renew)).status).toBe(401);
  expect((await post("/api/extension", device, renew, "https://wrong.example")).status).toBe(401);
  expect((await post("/api/extension", device, {})).status).toBe(401);
  const access = await (await post("/api/extension", device, renew)).json();
  expect(access.token).toBeTruthy();
  const view = await (await post("/api/extension", access.token, {})).json();
  expect(view).toEqual({ workspace: "My workspace", entries: [], projects: [] });
  const workspace = await (
    await post("/api/member", owner, {
      action: "start_workspace",
      operation: crypto.randomUUID(),
      input: { name: "Example", client: "Customer", project: "Studio", zone: "UTC", price: 4400, currency: "USD" }
    })
  ).json();
  const project = workspace.projects[0];
  // Use a different local day if the test happens to run at Monday midnight.
  const now = new Date();
  const zone = now.getUTCDay() === 1 && now.getUTCHours() === 0 ? "America/New_York" : "UTC";
  const start = Math.floor(now.getTime() / 1000) - 200;
  const entries = Array.from({ length: 24 }, (_, i) => ({
    id: crypto.randomUUID(),
    project: project.id,
    rate: project.rates[0].id,
    start: start + i,
    end: start + i + 1,
    billable: true,
    revision: 1,
    memo: `Task ${i}`
  }));
  await pg.query("update hours.workspaces set data=jsonb_set(data,'{entries}',$2::jsonb) where owner=$1", [
    owner,
    JSON.stringify(entries)
  ]);
  const weekly = await (await post("/api/extension", access.token, { zone })).json();
  expect(weekly.workspace).toBe("Example");
  expect(weekly.projects[0]).toMatchObject({ name: "Studio", clientName: "Customer" });
  expect(weekly.entries).toHaveLength(24);
  expect(JSON.stringify(weekly)).not.toMatch(/price|budget|currency|cost|address|theme/);
  const window = { from: start - 3600, until: start + 3600 };
  const older = { ...entries[0], id: crypto.randomUUID(), start: window.from - 1000, end: window.from - 900 };
  const crossing = { ...entries[0], id: crypto.randomUUID(), start: window.from - 10, end: window.from + 10 };
  const later = { ...entries[0], id: crypto.randomUUID(), start: window.until + 10, end: window.until + 20 };
  await pg.query("update hours.workspaces set data=jsonb_set(data,'{entries}',$2::jsonb) where owner=$1", [
    owner,
    JSON.stringify([...entries, older, crossing, later])
  ]);
  const recent = await (await post("/api/extension", access.token, { zone, history: window })).json();
  expect(recent.history).toEqual({ ...window, hasEarlier: true, canReadEarlier: true });
  expect(recent.entries).toHaveLength(25);
  expect(recent.entries.some((entry: { id: string }) => entry.id === crossing.id)).toBe(true);
  expect(recent.entries.some((entry: { id: string }) => entry.id === later.id || entry.id === older.id)).toBe(false);
  const previous = { from: window.from - 86_400, until: window.from };
  const past = await (await post("/api/extension", access.token, { zone, history: previous })).json();
  expect(past.history).toEqual({ ...previous, hasEarlier: false, canReadEarlier: true });
  expect(past.entries.map((entry: { id: string }) => entry.id).sort()).toEqual([older.id, crossing.id].sort());
  for (const history of [
    { from: 0, until: 100 * 86_400 },
    { from: 10, until: 10 },
    { from: -1, until: 10 },
    { from: start, until: start + 10, private: true }
  ])
    expect((await post("/api/extension", access.token, { zone, history })).status).toBe(400);
  expect(JSON.stringify(past)).not.toMatch(/price|budget|currency|cost|address|theme/);
  expect((await post("/api/member", access.token, {})).status).toBe(401);
  expect((await post("/api/extension", access.token, { action: "set_theme" })).status).toBe(400);
  expect((await post("/api/extension", access.token, renew)).status).toBe(401);
  const { grants } = await (await post("/api/member", owner, {})).json();
  expect(grants).toHaveLength(1);
  const id = grants[0].id;
  expect(grants[0].tools).toContain("read_history");
  // Connections approved before history was added must not silently gain it.
  await pg.query("update hours.grants set tools=$2::jsonb where id=$1", [
    id,
    JSON.stringify(["start_timer", "stop_timer", "switch_timer"])
  ]);
  const legacy = await (await post("/api/extension", access.token, { zone, history: window })).json();
  expect(legacy.history).toEqual({ ...window, hasEarlier: false, canReadEarlier: false });
  expect(
    (
      await post("/api/extension", access.token, {
        zone,
        history: { from: start - 10 * 86_400, until: start - 9 * 86_400 }
      })
    ).status
  ).toBe(400);
  const saved = await pg.query("select * from hours.grants where id=$1", [id]);
  expect(JSON.stringify(saved.rows)).not.toContain(device);
  expect(JSON.stringify(saved.rows)).not.toContain(access.token);
  await pg.query("update hours.grants set access_expires=now() where id=$1", [id]);
  expect((await post("/api/extension", access.token, {})).status).toBe(401);
  const next = await (await post("/api/extension", device, renew)).json();
  expect(next.token).not.toBe(access.token);
  expect((await post("/api/extension", next.token, {})).status).toBe(200);
  await post("/api/member", owner, { action: "revoke", input: id });
  expect((await post("/api/extension", next.token, {})).status).toBe(401);
  expect((await post("/api/extension", next.token, { zone, history: window })).status).toBe(401);
  expect((await post("/api/extension", device, renew)).status).toBe(401);
});

test("an unclaimed approval expires, and Disconnect also removes server access", async () => {
  for (const expire of [true, false]) {
    const device = crypto.randomUUID() + crypto.randomUUID();
    const challenge = await digest(device);
    await post("/api/member", owner, { action: "approve_extension", input: { challenge } });
    if (expire) {
      await pg.query("update hours.grants set expires=now() where device_digest=$1", [challenge]);
    } else {
      const session = await post("/api/extension", device, { action: "renew_extension" });
      const { token } = await session.json();
      expect((await post("/api/extension", device, { action: "disconnect_extension" })).status).toBe(200);
      expect((await post("/api/extension", token, {})).status).toBe(401);
    }
    expect((await post("/api/extension", device, { action: "renew_extension" })).status).toBe(401);
  }
});
