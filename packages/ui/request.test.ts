import { afterEach, expect, test, vi } from "vite-plus/test";
import { AccessExpired, readSnapshot, request } from "./request.ts";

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

test("retry a transient snapshot failure once and never retry a command or denied access", async () => {
  const fetch = vi.fn(async () => new Response(null, { status: 503 }));
  vi.stubGlobal("fetch", fetch);
  await expect(request("/api/member", "test", { action: "issue_invoice" })).rejects.toThrow("HTTP 503");
  expect(fetch).toHaveBeenCalledTimes(1);
  fetch.mockResolvedValueOnce(new Response(null, { status: 401 }));
  await expect(readSnapshot("/api/portal", "revoked")).rejects.toBeInstanceOf(AccessExpired);
  expect(fetch).toHaveBeenCalledTimes(2);
  await expect(readSnapshot("/api/portal", "test")).rejects.toThrow("HTTP 503");
  expect(fetch).toHaveBeenCalledTimes(4);
});
