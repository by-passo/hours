import { z } from "zod";

// Never pass user text to Date.parse: it can swap day and month or roll an
// impossible date into the next month. Date-only values have no UTC offset.
function iso(year: string, month: string, day: string) {
  const value = `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
  return z.regexes.date.test(value) && year !== "0000" ? value : "";
}

export function dateInputFormat(locale?: string) {
  const options = { calendar: "gregory", timeZone: "UTC" };
  const order = new Intl.DateTimeFormat(locale, options)
    .formatToParts(0)
    .map(({ type }) => type)
    .filter((type) => type === "day" || type === "month" || type === "year");
  const labels = { day: "DD", month: "MM", year: "YYYY" };
  const hint = order.map((part) => labels[part]).join("/");

  function display(value: string) {
    if (!value) return "";
    const [year, month, day] = value.split("-");
    const parts = { year, month, day };
    return order.map((part) => parts[part]).join("/");
  }

  const months = new Map<string, string>();
  for (const language of ["en", locale]) {
    for (const month of ["short", "long"] as const) {
      const format = new Intl.DateTimeFormat(language, { ...options, month });
      for (let i = 0; i < 12; i++) {
        const name = format
          .format(Date.UTC(2000, i, 1))
          .toLowerCase()
          .replace(/\.$/, "");
        months.set(name, String(i + 1));
      }
    }
  }

  function parse(text: string) {
    const raw = text.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return iso(raw.slice(0, 4), raw.slice(5, 7), raw.slice(8));
    if (/^\d{1,4}([/.-])\d{1,2}\1\d{1,4}$/.test(raw)) {
      const parts = raw.split(/[/.-]/);
      return iso(parts[order.indexOf("year")], parts[order.indexOf("month")], parts[order.indexOf("day")]);
    }
    const written = /^(?:(\d{1,2})\s+([\p{L}\p{M}]+)\.?|([\p{L}\p{M}]+)\.?\s+(\d{1,2})),?\s+(\d{4})$/u.exec(raw);
    if (!written) return "";
    const [, dayFirst, after, before, dayLast, year] = written;
    const month = months.get((after ?? before).toLowerCase());
    return month ? iso(year, month, dayFirst ?? dayLast) : "";
  }

  return { hint, display, parse };
}
