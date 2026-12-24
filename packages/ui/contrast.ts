export function luminance(color: string) {
  const [r, g, b] = [1, 3, 5]
    .map((i) => parseInt(color.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function ink(color: string) {
  return luminance(color) > 0.179 ? "black" : "white";
}

export function contrast(a: string, b: string) {
  const left = luminance(a);
  const right = luminance(b);
  return (Math.max(left, right) + 0.05) / (Math.min(left, right) + 0.05);
}

function shade(seed: string, toward: number, step: number) {
  return (
    "#" +
    [1, 3, 5]
      .map((index) => {
        const channel = parseInt(seed.slice(index, index + 2), 16);
        return Math.round(channel + ((toward - channel) * step) / 100)
          .toString(16)
          .padStart(2, "0");
      })
      .join("")
  );
}

// Keep the source swatch. Derive opaque colors for each surface, including
// the light paper used for PDF output even when the editor itself is dark.
export function paymentPalette(value: string, dark: boolean) {
  const seed = /^#[\da-f]{6}$/i.test(value) ? value : "#665344";
  const surfaces = dark ? ["#302822", "#1b1917", "#000000"] : ["#f0ebe3", "#ffffff"];
  const foreground = ink(seed) === "black" ? "#000000" : "#ffffff";
  let fill = seed;
  let accent = seed;
  for (let step = 1; step <= 100 && contrast(fill, foreground) < 4.85; step++)
    fill = shade(seed, foreground === "#000000" ? 255 : 0, step);
  for (let step = 1; step <= 100 && surfaces.some((surface) => contrast(accent, surface) < 4.85); step++)
    accent = shade(seed, dark ? 255 : 0, step);
  return { fill, foreground, accent };
}
