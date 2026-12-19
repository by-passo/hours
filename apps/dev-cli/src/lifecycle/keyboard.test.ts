import { PassThrough } from "node:stream";
import { expect, test, vi } from "vite-plus/test";
import { captureKeyboard } from "./keyboard.ts";

test("keyboard ownership is released before prompts or shutdown", () => {
  const input = Object.assign(new PassThrough(), { isRaw: false, setRawMode: vi.fn() });
  const events: string[] = [];
  const release = captureKeyboard((key) => events.push(key), input);
  for (const key of ["h", "U", "r", "s", "a", "\u001b[B", "q", "\u0003"]) input.write(key);
  release();
  expect(events).toEqual(["h", "u", "r", "s", "a", "quit", "quit"]);
  expect(input.listenerCount("data")).toBe(0);
  expect(input.setRawMode.mock.calls).toEqual([[true], [false]]);
});
