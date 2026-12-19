import { select } from "@clack/prompts";

// Redraw the active Clack prompt rather than starting a competing timer UI.
// Only a completely idle prompt is allowed to submit its initial selection.
export async function timedSelect(options: Parameters<typeof select<string>>[0], prompt = select<string>) {
  const input = options.input ?? process.stdin;
  let remaining = 5;
  function cancel() {
    clearInterval(timer);
    remaining = 0;
  }
  const timer = setInterval(() => {
    remaining--;
    if (remaining > 0) input.emit("keypress", undefined, { name: "countdown", sequence: "" });
    else {
      cancel();
      input.emit("keypress", "\r", { name: "return", sequence: "\r" });
    }
  }, 1000);
  input.once("data", cancel);
  try {
    return await prompt({
      ...options,
      input,
      get message() {
        return remaining > 0 ? `${options.message} Defaults in ${remaining}s` : options.message;
      }
    });
  } finally {
    cancel();
    input.off("data", cancel);
  }
}
