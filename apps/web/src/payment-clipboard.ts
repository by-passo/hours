import { paymentSite } from "./payment-brand.ts";

export type ClipboardState = "off" | "checking" | "watching" | "once" | "blocked" | "unavailable";

// Start only from the user's click. A successful one-off paste is not
// permission to keep reading when focus returns to the editor.
export async function watchPaymentClipboard(
  signal: AbortSignal,
  suggest: (url: string) => void,
  status: (state: ClipboardState) => void
) {
  const clipboard = navigator.clipboard;
  if (!clipboard?.readText) {
    status("unavailable");
    return;
  }
  let revision = 0;
  const focused = () => !document.hidden && document.hasFocus();
  function blocked() {
    if (signal.aborted) return;
    suggest("");
    status("blocked");
  }
  async function read() {
    if (signal.aborted || !focused()) return;
    const current = ++revision;
    try {
      const text = (await clipboard.readText()).trim();
      if (signal.aborted || current !== revision || !focused()) return;
      // Discard non-links here. Never keep arbitrary clipboard contents in
      // application state, logs, autosave or the provider lookup.
      suggest(paymentSite(text) ? text : "");
    } catch {
      if (current === revision) blocked();
    }
  }
  await read();
  if (signal.aborted) return;
  let permission: PermissionStatus;
  try {
    permission = await navigator.permissions.query({ name: "clipboard-read" as PermissionName });
  } catch {
    if (!signal.aborted) status("once");
    return;
  }
  if (signal.aborted) return;
  if (permission.state !== "granted") {
    if (permission.state === "denied") blocked();
    else status("once");
    return;
  }
  status("watching");
  permission.addEventListener(
    "change",
    () => {
      if (permission.state !== "granted") blocked();
    },
    { signal }
  );
  clipboard.addEventListener("clipboardchange", read, { signal });
  window.addEventListener("focus", read, { signal });
  document.addEventListener("visibilitychange", read, { signal });
}
