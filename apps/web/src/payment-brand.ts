import { getDomain } from "tldts";
import { invoiceLink, type PaymentLink } from "../../../packages/contracts/invoice.ts";

// The registrable domain can have a multi-part suffix, such as com.br.
// The full destination stays separate from this public branding request.
export function paymentSite(url: string) {
  if (url.length > 2048 || !invoiceLink(url)) return;
  const domain = getDomain(new URL(url).hostname);
  if (!domain) return;
  const name = domain.split(".")[0];
  const provider = domain === "higlobe.com" ? "HiGlobe" : name[0].toUpperCase() + name.slice(1, 60);
  return { domain, provider };
}

export function fallbackColor(kind: PaymentLink["kind"], host: string) {
  if (/(^|\.)higlobe\.com$/.test(host)) return "#f058a6";
  return { payment: "#6860c6", pix: "#178578", invoices: "#a65316", time: "#3475aa" }[kind];
}

// Quantize nearby antialiasing shades together. Prefer chromatic pixels to
// the white tile behind a logo, but retain monochrome artwork as a fallback.
export function dominantColor(pixels: Uint8ClampedArray) {
  const bins = new Map<number, { count: number; red: number; green: number; blue: number; weight: number }>();
  for (let i = 0; i < pixels.length; i += 4) {
    const r = pixels[i],
      g = pixels[i + 1],
      b = pixels[i + 2];
    if (pixels[i + 3] < 150 || Math.min(r, g, b) > 235) continue;
    const key = (r >> 4) * 256 + (g >> 4) * 16 + (b >> 4);
    const bin = bins.get(key) ?? { count: 0, red: 0, green: 0, blue: 0, weight: 0 };
    bin.red += r;
    bin.green += g;
    bin.blue += b;
    bin.count++;
    bin.weight += 1 + (Math.max(r, g, b) - Math.min(r, g, b)) / 48;
    bins.set(key, bin);
  }
  const best = [...bins.values()].sort((a, b) => b.weight - a.weight)[0];
  if (best)
    return (
      "#" +
      [best.red, best.green, best.blue]
        .map((c) =>
          Math.round(c / best.count)
            .toString(16)
            .padStart(2, "0")
        )
        .join("")
    );
}

export async function sampleIcon(source: string) {
  const image = new Image();
  image.src = source;
  await image.decode();
  const tile = document.createElement("canvas");
  tile.width = tile.height = 32;
  const context = tile.getContext("2d")!;
  context.drawImage(image, 0, 0, 32, 32);
  const color = dominantColor(context.getImageData(0, 0, 32, 32).data);
  if (color) return { icon: tile.toDataURL("image/png"), color };
}

export async function findBrand(domain: string, icon: (host: string) => Promise<string | undefined>) {
  try {
    const source = await icon(domain);
    return source ? await sampleIcon(source) : undefined;
  } catch {
    // An unavailable or unreadable icon must never block a payment link.
    return;
  }
}
