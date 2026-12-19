import { expect, test } from "vite-plus/test";
import { parseOptions, selectServices } from "./options.ts";

test("defaults and explicit service combinations preserve dependencies and order", () => {
  expect(parseOptions([]).prompt).toBe(true);
  expect(parseOptions(["--", "--defaults"])).toMatchObject({
    prompt: false,
    services: ["web", "extension", "supabase"]
  });
  expect(parseOptions(["--services", "extension, web", "--services=web"]).services).toEqual([
    "web",
    "extension",
    "supabase"
  ]);
  expect(parseOptions(["--exclude", "web"]).services).toEqual(["extension"]);
  expect(parseOptions(["--services", "supabase"]).services).toEqual(["supabase"]);
  expect(selectServices(["web"])).toEqual(["web", "supabase"]);
  expect(selectServices(["extension"])).toEqual(["extension"]);
});

test("direct runs work without a prompt, including local email auth", () => {
  expect(parseOptions(["--auth", "--keep-platforms"])).toMatchObject({
    auth: true,
    keepPlatforms: true,
    prompt: false
  });
  expect(parseOptions(["--services", "web"], { HOURS_LOCAL_AUTH: "1" }).auth).toBe(true);
});

test("invalid service combinations fail before touching processes or Docker", () => {
  expect(() => parseOptions(["--services=not-an-app"])).toThrow(/Unknown service/);
  expect(() => parseOptions(["--services="])).toThrow();
  expect(() => parseOptions(["--defaults", "--services=web"])).toThrow();
  expect(() => parseOptions(["--exclude=all"])).toThrow();
  expect(() => parseOptions(["--exclude=supabase"])).toThrow(/requires/);
});
