import { z } from "zod";

const line = z.string().trim().max(160);
export const billingAddress = z.strictObject({
  street: line,
  unit: line,
  district: line,
  city: line,
  region: line,
  postalCode: z.string().trim().max(30)
});
export type BillingAddress = z.infer<typeof billingAddress>;

export function formatBillingAddress(address: BillingAddress, country?: string) {
  const city = [address.city.trim(), address.region.trim()].filter(Boolean).join(", ");
  const locality = [city, address.postalCode.trim()].filter(Boolean).join(" ");
  const lines = [address.street, address.unit, address.district, locality].map((s) => s.trim()).filter(Boolean);
  if (lines.length && country?.trim()) lines.push(country.trim());
  return lines.join("\n");
}

// Existing free-form addresses must never be guessed into fields. Only split
// an unambiguous US address when formatting it reproduces the original.
export function parseLegacyAddress(value: string, country?: string) {
  const lines = value.trim().split("\n");
  const hasCountry = lines.at(-1) === "United States";
  if (country && country !== "United States") return;
  if (!hasCountry) return;
  const values = lines.slice(0, -1);
  if (values.length !== 2) return;
  const match = values[1].match(/^(.+), ([A-Z]{2}) (\d{5}(?:-\d{4})?)$/);
  const states =
    "AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY AS GU MP PR VI";
  if (!match || !states.split(" ").includes(match[2])) return;
  const address = { street: values[0], unit: "", district: "", city: match[1], region: match[2], postalCode: match[3] };
  if (formatBillingAddress(address, "United States") !== value.trim()) return;
  return { address, country: country ?? "United States" };
}
