import { expect, test, vi } from "vite-plus/test";
import { analyticsConfig, sendAnalytics } from "./analytics.ts";

const website = "550e8400-e29b-41d4-a716-446655440000";

test("analytics requires a valid HTTPS origin and public website ID", () => {
  expect(analyticsConfig("https://metrics.example", website)).toEqual({
    endpoint: "https://metrics.example/api/send",
    website
  });
  for (const url of [
    "",
    "http://metrics.example",
    "https://user:secret@metrics.example",
    "https://metrics.example/path",
    "https://metrics.example/?x=1"
  ]) {
    expect(analyticsConfig(url, website)).toBeUndefined();
  }
  expect(analyticsConfig("https://metrics.example", "not-a-uuid")).toBeUndefined();
});

test("only consented, privacy-permitted, allowlisted events leave the browser", async () => {
  const config = analyticsConfig("https://metrics.example", website)!;
  const request = vi.fn(async () => new Response(null, { status: 200 }));
  const send = (allowed: boolean, privacy: boolean, event = "setup_completed", context: unknown = {}) =>
    sendAnalytics(config, allowed, privacy, event, context, request as typeof fetch);
  expect(await send(false, false)).toBe(false);
  expect(await send(true, true)).toBe(false);
  expect(await send(true, false, "secret-event")).toBe(false);
  expect(await send(true, false, "setup_completed", { name: "Private client" })).toBe(false);
  expect(request).not.toHaveBeenCalled();
  expect(await send(true, false, "setup_completed", { teamSize: "2-9", goal: "invoicing" })).toBe(true);
  const [url, options] = request.mock.calls[0] as unknown as [string, RequestInit];
  expect(url).toBe("https://metrics.example/api/send");
  expect(options).toMatchObject({ credentials: "omit", referrerPolicy: "no-referrer", redirect: "error" });
  if (typeof options.body !== "string") throw new Error("Expected a JSON request body");
  expect(JSON.parse(options.body)).toEqual({
    type: "event",
    payload: { website, url: "/product", name: "setup_completed", data: { teamSize: "2-9", goal: "invoicing" } }
  });
  expect(JSON.stringify(options)).not.toMatch(/Private client|authorization|referrer.*https/i);
});

test("an unavailable analytics server never breaks the product", async () => {
  const config = analyticsConfig("https://metrics.example", website)!;
  expect(
    await sendAnalytics(
      config,
      true,
      false,
      "timer_started",
      undefined,
      vi.fn(async () => {
        throw new Error("offline");
      }) as typeof fetch
    )
  ).toBe(false);
});
