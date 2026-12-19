import { afterEach, expect, test, vi } from "vite-plus/test";
import { request } from "./request.ts";

afterEach(() => vi.unstubAllGlobals());

test("startup errors report the HTTP status rather than a JSON parse failure", async () => {
  vi.stubGlobal("fetch", async () => new Response(null, { status: 403 }));
  await expect(request("/api/config")).rejects.toThrow("HTTP 403");
  await expect(request("/api/member", "", {})).rejects.toThrow("HTTP 403");
});

test("keep a server validation error when available", async () => {
  vi.stubGlobal("fetch", async () => Response.json({ error: "Check the amount." }, { status: 400 }));
  await expect(request("/api/member", "", {})).rejects.toThrow("Check the amount.");
});
