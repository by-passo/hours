import { PassThrough } from "node:stream";
import { expect, test, vi } from "vite-plus/test";
import { DevelopmentView } from "./view.ts";
import { timedSelect } from "./timed-select.ts";

test("automation prints selected URLs without terminal escape sequences or credentials", async () => {
  const output = new PassThrough();
  const view = new DevelopmentView(false, output);
  await view.operation("Starting", async () => view.write("\x1b[31mApp log\x1b[0m"));
  view.urls(["web"], {
    studio: "Studio URL",
    env: {
      VITE_LOCAL_AUTH: "1",
      VITE_SUPABASE_URL: "API URL",
      VITE_MAILPIT_URL: "Inbox URL",
      VITE_SUPABASE_PUBLISHABLE_KEY: "hidden",
      HOURS_DATABASE_URL: "hidden"
    }
  });
  view.controls(["web"]);
  const text = output.read().toString();
  expect(text).toContain("App log\nDevelopment URLs");
  expect(text).toContain("Studio URL");
  expect(text).not.toMatch(/hidden|WXT/);
  expect(text).not.toContain("\x1b");
});

test("a prompt owns the terminal until it is safe to resume app logs", async () => {
  const output = new PassThrough();
  const view = new DevelopmentView(true, output);
  view.controls(["extension"]);
  expect(output.read().toString()).toContain("[h]");
  await view.prompt(async () => {
    output.read();
    view.write("log while selecting");
    expect(output.read()).toBeNull();
  });
  expect(output.read().toString()).toBe("log while selecting\n");
  view.toggleHelp();
  view.controls(["extension"]);
  expect(output.read().toString()).toContain("restart selected");
});

test("startup keeps a transient log tail, with context retained if the build fails", async () => {
  const output = new PassThrough();
  const view = new DevelopmentView(true, output);
  await expect(
    view.operation("Starting", async () => {
      for (let i = 0; i < 8; i++) view.write(`build step ${i}`);
      output.read();
      throw new Error("failed");
    })
  ).rejects.toThrow("failed");
  const diagnostics = output.read().toString();
  expect(diagnostics).toContain("build step 0");
  expect(diagnostics).toContain("build step 7");
});

test.each([true, false])("startup accepts defaults only when idle (%s)", async (idle) => {
  vi.useFakeTimers();
  const input = new PassThrough();
  try {
    const enter = vi.fn();
    const answer = timedSelect(
      { input, initialValue: "defaults", message: "Start?", options: [{ value: "defaults" }] },
      (opts) =>
        new Promise((resolve) => {
          input.on("keypress", (_, key) => {
            if (key.name === "return") {
              enter();
              resolve(opts.initialValue!);
            }
          });
          input.once("finish", () => resolve("custom"));
        })
    );
    if (!idle) input.emit("data", Buffer.from("x"));
    await vi.advanceTimersByTimeAsync(5000);
    input.end();
    expect(await answer).toBe(idle ? "defaults" : "custom");
    expect(enter).toHaveBeenCalledTimes(idle ? 1 : 0);
    expect(input.listenerCount("data")).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});
