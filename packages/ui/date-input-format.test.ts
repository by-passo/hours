import { expect, test } from "vite-plus/test";
import { dateInputFormat } from "./date-input-format.ts";

test("date input always reads numeric dates in its displayed order, without guessing", () => {
  const usa = dateInputFormat("en-US");
  const br = dateInputFormat("pt-BR");
  const jp = dateInputFormat("ja-JP");
  expect(usa.display("2026-12-07")).toBe("12/07/2026");
  expect(br.display("2026-12-07")).toBe("07/12/2026");
  expect(jp.display("2026-12-07")).toBe("2026/12/07");
  expect(usa.parse("7/12/2026")).toBe("2026-07-12");
  expect(br.parse("7/12/2026")).toBe("2026-12-07");
  expect(jp.parse("2026/12/7")).toBe("2026-12-07");
  expect(br.parse("12/31/2026")).toBe("");
  expect(usa.parse("31/12/2026")).toBe("");
});

test("a pasted ISO day and named months are independent of the numeric order", () => {
  const br = dateInputFormat("pt-BR");
  for (const raw of ["2026-12-07", "Dec 7, 2026", "7 Dec 2026", "7 DEZ. 2026", "7 dezembro 2026"]) {
    expect(br.parse(raw)).toBe("2026-12-07");
  }
});

test("time zones never roll dates forward and invalid or partial dates have no form value", () => {
  const dates = dateInputFormat("en-US");
  for (const day of ["0001-01-01", "2000-02-29", "2024-03-10", "2024-11-03", "9999-12-31"]) {
    expect(dates.parse(dates.display(day))).toBe(day);
  }
  for (const raw of ["", "1/2/20", "2/29/1900", "Feb 30, 2024", "2023-02-29", "0000-01-01", "3/2/2024 x"]) {
    expect(dates.parse(raw)).toBe("");
  }
});
