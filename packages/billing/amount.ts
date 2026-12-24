import { requireValid } from "../contracts/index.ts";

export function lineAmount(seconds: number, price: number) {
  const cents = Number((BigInt(seconds) * BigInt(price) + 1800n) / 3600n);
  requireValid(Number.isSafeInteger(cents), "Amount too large.");
  return cents;
}
