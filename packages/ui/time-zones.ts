import { rawTimeZones } from "@vvo/tzdb";

// Treat the catalog as search metadata, not as an authority on civil time.
// Two zones with the same clock today can differ on historical import dates.
const locations = new Map(rawTimeZones.flatMap((zone) => zone.group.map((id) => [id, zone] as const)));
const common = [
  "UTC",
  "America/Sao_Paulo",
  "America/New_York",
  "America/Chicago",
  "America/Denver",
  "America/Los_Angeles",
  "America/Toronto",
  "America/Mexico_City",
  "Europe/London",
  "Europe/Lisbon",
  "Europe/Paris",
  "Europe/Berlin",
  "Africa/Johannesburg",
  "Asia/Dubai",
  "Asia/Singapore",
  "Asia/Tokyo",
  "Australia/Sydney"
];

export function deviceZone() {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
}

function normalized(text: string) {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[/_]/g, " ").replace(/−/g, "-").trim();
}

export function describeZone(id: string, now = new Date()) {
  const location = locations.get(id);
  const place = id.split("/").at(-1)!.replaceAll("_", " ");
  const city = location?.mainCities.find((c) => normalized(c) === normalized(place)) ?? place;
  const label = location ? `${city}, ${location.countryName}` : city;
  const time = new Intl.DateTimeFormat("en", { timeZone: id, timeZoneName: "longOffset" });
  const gmt = time.formatToParts(now).find((p) => p.type === "timeZoneName")!.value;
  const offset = gmt === "GMT" ? "UTC+00:00" : gmt.replace("GMT", "UTC");
  const search = normalized(
    [
      label,
      id,
      offset,
      gmt,
      location?.alternativeName,
      location?.abbreviation,
      location?.dstAbbreviation,
      location?.countryCode,
      location?.name === id ? location.mainCities.join(" ") : ""
    ].join(" ")
  );
  return { id, label, offset, search };
}

export type Zone = ReturnType<typeof describeZone>;

export function zoneOptions(current: string, device: string, now = new Date()) {
  const first = new Set([device, current, ...common]);
  const remaining = Intl.supportedValuesOf("timeZone").filter((id) => !first.has(id));
  const byCity = (a: Zone, b: Zone) => a.label.localeCompare(b.label, "en");
  const option = (id: string) => describeZone(id, now);
  return [...Array.from(first, option), ...remaining.map(option).sort(byCity)];
}

export function matchingZones(options: Zone[], query: string) {
  const term = normalized(query);
  if (!term) return options;
  const words = term.split(/\s+/);
  const matches = options.filter((item) => words.every((word) => item.search.includes(word)));
  // A city/ID match ranks ahead of places sharing an abbreviation or region.
  const rank = (item: Zone) => {
    if (normalized(item.id) === term) return 0;
    if (normalized(item.label).startsWith(term)) return 1;
    if (normalized(item.label).includes(term)) return 2;
    return 3;
  };
  return matches.sort((a, b) => rank(a) - rank(b) || a.label.localeCompare(b.label, "en"));
}
