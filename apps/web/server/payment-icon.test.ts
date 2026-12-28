import { expect, test } from "vite-plus/test";
import { paymentIcon } from "./payment-icon.ts";

test("icon lookup sends only the hostname to a fixed origin and rejects redirects and non-images", async () => {
  const requests: string[] = [];
  const fetchIcon: typeof fetch = async (url, options) => {
    requests.push(typeof url === "string" ? url : "unexpected");
    expect(options).toMatchObject({ redirect: "error", credentials: "omit" });
    return new Response(new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]));
  };
  for (const invalid of ["https://example.org/path", "example.org?a=b", "127.0.0.1", "user@example.org", "../"]) {
    await expect(paymentIcon(invalid, fetchIcon)).rejects.toThrow();
  }
  expect(await paymentIcon("payments.example.test", fetchIcon)).toBeUndefined();
  expect(await paymentIcon("EXAMPLE.ORG", fetchIcon)).toBe("data:image/png;base64,iVBORw0KGgo=");
  await paymentIcon("checkout.eu.shop.example.co.uk", fetchIcon);
  await paymentIcon("account.pay.example.com.br", fetchIcon);
  expect(requests).toEqual([
    "https://icons.duckduckgo.com/ip3/example.org.ico",
    "https://icons.duckduckgo.com/ip3/example.co.uk.ico",
    "https://icons.duckduckgo.com/ip3/example.com.br.ico"
  ]);
  for (const response of [
    new Response("<svg />"),
    new Response(new Uint8Array(131073)),
    new Response(null, { status: 302 })
  ]) {
    expect(await paymentIcon("example.org", async () => response)).toBeUndefined();
  }
});
