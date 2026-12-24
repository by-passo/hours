import { expect, test, vi } from "vite-plus/test";
import { lookupPostal, postalProvider } from "./postal-lookup.ts";

test("only valid US ZIP and Brazilian CEP codes are sent to their fixed providers", async () => {
  expect(postalProvider("US", "84047-1234")).toMatchObject({
    url: "https://api.zippopotam.us/us/84047"
  });
  expect(postalProvider("BR", "01001-000")).toMatchObject({ url: "https://viacep.com.br/ws/01001000/json/" });
  for (const [country, code] of [
    ["US", "84"],
    ["US", "84047/../../"],
    ["BR", "0100a000"],
    ["GB", "SW1A 1AA"]
  ]) {
    expect(postalProvider(country, code)).toBeUndefined();
  }
  const request = vi.fn(async () =>
    Response.json({ places: [{ "place name": "Midvale", "state abbreviation": "UT" }] })
  );
  const result = await lookupPostal("US", "84047-1234", request as typeof fetch, new AbortController().signal);
  expect(result).toEqual([{ city: "Midvale", region: "UT" }]);
  expect(request).toHaveBeenCalledWith(
    "https://api.zippopotam.us/us/84047",
    expect.objectContaining({ credentials: "omit", referrerPolicy: "no-referrer", redirect: "error" })
  );
});

test("Brazil lookup supplies street and district; multiple cities remain choices", async () => {
  const br = vi.fn(async () =>
    Response.json({ logradouro: "Praça da Sé", bairro: "Sé", localidade: "São Paulo", uf: "SP" })
  );
  expect(await lookupPostal("BR", "01001000", br as typeof fetch, new AbortController().signal)).toEqual([
    { street: "Praça da Sé", district: "Sé", city: "São Paulo", region: "SP" }
  ]);
  const us = vi.fn(async () =>
    Response.json({
      places: [
        { "place name": "One", "state abbreviation": "UT" },
        { "place name": "Two", "state abbreviation": "UT" },
        { "place name": "One", "state abbreviation": "UT" }
      ]
    })
  );
  expect(await lookupPostal("US", "84047", us as typeof fetch, new AbortController().signal)).toEqual([
    { city: "One", region: "UT" },
    { city: "Two", region: "UT" }
  ]);
});

test("missing, malformed or unreachable lookups never produce a misleading address", async () => {
  for (const response of [
    new Response(null, { status: 404 }),
    Response.json({ erro: true }),
    Response.json({ places: [] })
  ]) {
    expect(
      await lookupPostal("BR", "01001000", vi.fn(async () => response) as typeof fetch, new AbortController().signal)
    ).toEqual([]);
  }
  await expect(
    lookupPostal(
      "US",
      "84047",
      vi.fn(async () => {
        throw new Error("offline");
      }) as typeof fetch,
      new AbortController().signal
    )
  ).rejects.toThrow("offline");
});
