import { z } from "zod";
import { getDomain } from "tldts";

const domain = z
  .string()
  .toLowerCase()
  .max(253)
  .regex(/^(?:[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?\.)+[a-z]{2,63}$/);

// This read accepts only a hostname. No payment path, request credentials,
// redirects or requests to arbitrary origins, including from local owner mode.
export async function paymentIcon(input: unknown, request: typeof fetch) {
  // Repeat the public suffix lookup at the network boundary for older clients.
  const host = getDomain(domain.parse(input));
  if (!host || /\.(?:test|localhost|invalid|internal|local|example)$/.test(host)) return;
  const limit = 128 * 1024;
  try {
    const result = await request(`https://icons.duckduckgo.com/ip3/${host}.ico`, {
      redirect: "error",
      credentials: "omit",
      signal: AbortSignal.timeout(3500)
    });
    if (!result.ok || !result.body || Number(result.headers.get("content-length")) > limit) return;
    const reader = result.body.getReader();
    const bytes = new Uint8Array(limit);
    let position = 0;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value.length + position > limit) {
        await reader.cancel();
        return;
      }
      bytes.set(value, position);
      position += value.length;
    }
    const signature = new DataView(bytes.buffer).getUint32(0);
    const type = signature === 0x89504e47 ? "png" : signature === 0x00000100 ? "x-icon" : "";
    if (!type) return;
    let raw = "";
    for (let i = 0; i < position; i += 8192)
      raw += String.fromCharCode(...bytes.subarray(i, Math.min(i + 8192, position)));
    return `data:image/${type};base64,${btoa(raw)}`;
  } catch {
    // A missing logo must never stop a manual payment instruction.
    return;
  }
}
