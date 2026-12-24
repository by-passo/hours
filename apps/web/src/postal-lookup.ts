import { z } from "zod";

export type PostalMatch = { city: string; region: string; street?: string; district?: string };

const services = {
  US: { name: "Zippopotam.us", website: "https://www.zippopotam.us/" },
  BR: { name: "ViaCEP", website: "https://viacep.com.br/" }
} as const;

export function postalService(country: string) {
  return country === "US" || country === "BR" ? services[country] : undefined;
}

export function postalProvider(country: string, postalCode: string) {
  const code = postalCode.trim();
  if (country === "US" && /^\d{5}(?:[- ]\d{4})?$/.test(code))
    return {
      ...services.US,
      url: `https://api.zippopotam.us/us/${code.slice(0, 5)}`
    };
  if (country === "BR" && /^\d{5}-?\d{3}$/.test(code))
    return {
      ...services.BR,
      url: `https://viacep.com.br/ws/${code.replace("-", "")}/json/`
    };
}

const text = z.string().trim().max(160);
const places = z.object({
  places: z
    .array(
      z.object({
        "place name": text.min(1),
        "state abbreviation": text.min(1)
      })
    )
    .max(100)
});
const cep = z.object({
  erro: z.boolean().optional(),
  localidade: text.optional(),
  uf: text.optional(),
  logradouro: text.optional(),
  bairro: text.optional()
});

// Request only the postal code, never the street or account credentials.
export async function lookupPostal(country: string, postalCode: string, request: typeof fetch, signal: AbortSignal) {
  const provider = postalProvider(country, postalCode);
  if (!provider) return [];
  const response = await request(provider.url, {
    signal,
    credentials: "omit",
    referrerPolicy: "no-referrer",
    redirect: "error",
    cache: "no-store"
  });
  if (response.status === 404) return [];
  if (!response.ok) throw new Error("Postal lookup unavailable.");
  const data: unknown = await response.json();
  if (country === "BR") {
    const parsed = cep.safeParse(data);
    if (!parsed.success || parsed.data.erro || !parsed.data.localidade || !parsed.data.uf) return [];
    return [
      {
        city: parsed.data.localidade,
        region: parsed.data.uf,
        ...(parsed.data.logradouro && { street: parsed.data.logradouro }),
        ...(parsed.data.bairro && { district: parsed.data.bairro })
      }
    ];
  }
  const parsed = places.safeParse(data);
  if (!parsed.success) return [];
  const unique = new Map<string, PostalMatch>();
  for (const place of parsed.data.places) {
    const match = { city: place["place name"], region: place["state abbreviation"] };
    unique.set(JSON.stringify(match), match);
  }
  return [...unique.values()];
}
