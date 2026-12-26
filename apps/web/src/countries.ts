import { rawTimeZones } from "@vvo/tzdb";
import type { Choice } from "../../../packages/ui/search-picker.tsx";

const aliases: Record<string, string[]> = {
  BR: ["Brasil"],
  US: ["USA", "United States of America", "Estados Unidos"],
  GB: ["UK", "Great Britain", "Reino Unido"]
};
const normalize = (value: string) => value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
const regions = new Intl.DisplayNames("en", { type: "region" });
const codes = new Map(rawTimeZones.map((zone) => [zone.countryCode, zone.countryName.trim()]));
const countries = Array.from(codes, ([id, name]) => ({
  id,
  label: regions.of(id) ?? name,
  search: normalize([id, name, regions.of(id), ...(aliases[id] ?? [])].join(" "))
})).sort((a, b) => a.label.localeCompare(b.label, "en"));

export function countryChoice(value?: string): Choice {
  if (!value) return { id: "", label: "Select country" };
  const term = normalize(value);
  return (
    countries.find((country) =>
      [country.id, country.label, codes.get(country.id), ...(aliases[country.id] ?? [])].some(
        (item) => item && normalize(item) === term
      )
    ) ?? { id: value, label: value }
  );
}

export function matchingCountries(query: string) {
  const term = normalize(query);
  if (!term) return countries;
  return countries
    .filter((country) => term.split(/\s+/).every((word) => country.search.includes(word)))
    .sort((a, b) => {
      const rank = (item: (typeof countries)[number]) =>
        normalize(item.id) === term ? 0 : normalize(item.label).startsWith(term) ? 1 : 2;
      return rank(a) - rank(b) || a.label.localeCompare(b.label, "en");
    });
}

// A suggestion for a new address only. Never infer from a UTC offset or
// expand a language alone into a country the browser didn't supply.
export function suggestedCountry(requestCode: string | undefined, zone: string, locale: string) {
  if (requestCode && codes.has(requestCode)) return countryChoice(requestCode).label;
  const location = rawTimeZones.find((item) => item.group.includes(zone));
  if (location) return countryChoice(location.countryCode).label;
  try {
    const region = new Intl.Locale(locale).region;
    if (region && codes.has(region)) return countryChoice(region).label;
  } catch {
    // An invalid locale still leaves the country picker usable.
  }
  return "";
}
