import type { Currency } from "../contracts/index.ts";

// A currency isn't a locale. Pick consistent display defaults for the pilot
// until clients can specify their own locale. All supported codes use cents.
const locales = { USD: "en-US", GBP: "en-GB", BRL: "pt-BR", EUR: "de-DE" } satisfies Record<Currency, string>;

function formats(code: string) {
  const locale = locales[code as Currency] ?? "en-US";
  const amount = new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const comma = amount.format(1) === "1,00";
  const options = { style: "currency", currency: code } as const;
  return {
    amount,
    comma,
    full: new Intl.NumberFormat(locale, options),
    whole: new Intl.NumberFormat(locale, { ...options, minimumFractionDigits: 0 })
  };
}

const cache = new Map<string, ReturnType<typeof formats>>();
function formatters(code: string) {
  const existing = cache.get(code);
  if (existing) return existing;
  const result = formats(code);
  cache.set(code, result);
  return result;
}

export function money(minor: number, code: string, compact = false) {
  const { whole, full } = formatters(code);
  return (compact && minor % 100 === 0 ? whole : full).format(minor / 100);
}

export function formatAmount(minor: number, code: string) {
  return formatters(code).amount.format(minor / 100);
}

export function parseAmount(raw: string, code: string) {
  let value = raw.trim();
  const { comma } = formatters(code);
  // Accept either keyboard's decimal key for ungrouped amounts. When
  // grouping is present it must match the selected currency's display.
  if (comma && /^\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?$/.test(value)) value = value.replaceAll(".", "");
  if (!comma && /^\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?$/.test(value)) value = value.replaceAll(",", "");
  if (!/^(?:\d+|\d*[.,]\d{1,2})$/.test(value)) return null;
  const [units, fraction = ""] = value.split(/[.,]/);
  const minor = Number(units + fraction.padEnd(2, "0"));
  return minor > 0 && minor <= 1_000_000_000 ? minor : null;
}
