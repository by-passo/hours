import type { Readable } from "node:stream";

export type Action = "quit" | "h" | "u" | "s" | "r" | "a";
type Input = Readable & { isRaw: boolean; setRawMode(raw: boolean): unknown };

export function captureKeyboard(dispatch: (action: Action) => void, input: Input = process.stdin) {
  const raw = input.isRaw;
  const paused = input.isPaused();
  function keypress(chunk: string | Buffer) {
    const key = chunk.toString().toLowerCase();
    if (key.includes("\u0003") || key === "q") dispatch("quit");
    else if (key === "r" || key === "s" || key === "a" || key === "h" || key === "u") dispatch(key);
  }
  input.setRawMode(true);
  input.on("data", keypress);
  input.resume();
  return () => {
    input.off("data", keypress);
    input.setRawMode(Boolean(raw));
    if (paused || !input.listenerCount("data")) input.pause();
  };
}
