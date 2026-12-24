import type { Project } from "../contracts/index.ts";

export function standardName(rates: Project["rates"]) {
  const names = new Set(rates.map((rate) => rate.name));
  let name = "Standard";
  for (let n = 2; names.has(name); n++) name = `Standard ${n}`;
  return name;
}
