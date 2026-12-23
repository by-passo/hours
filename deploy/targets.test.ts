import { expect, test } from "vite-plus/test";
import { databaseMatchesProject, validateTargets } from "./targets.ts";

const previewRef = "abcdefghijklmnopqrst";
const productionRef = "uvwxyzabcdefghijklmn";
const targets = {
  preview: { domain: "preview.hours.example", project: previewRef, url: `https://${previewRef}.supabase.co` },
  production: { domain: "hours.example", project: productionRef, url: `https://${productionRef}.supabase.co` }
};

test("release targets require distinct domains and Supabase projects", () => {
  expect(validateTargets(targets, "preview")).toEqual(targets.preview);
  expect(validateTargets(targets, "production")).toEqual(targets.production);
  expect(() =>
    validateTargets({ ...targets, preview: { ...targets.preview, domain: targets.production.domain } }, "preview")
  ).toThrow(/distinct domains/i);
  expect(() =>
    validateTargets({ ...targets, preview: { ...targets.production, domain: targets.preview.domain } }, "preview")
  ).toThrow(/distinct.*projects/i);
  expect(() =>
    validateTargets({ ...targets, preview: { ...targets.preview, url: targets.production.url } }, "preview")
  ).toThrow(/match.*project/i);
  expect(() => validateTargets({ ...targets, preview: { ...targets.preview, domain: "" } }, "preview")).toThrow();
  expect(() =>
    validateTargets({ ...targets, preview: { ...targets.preview, project: "12345678901234567890" } }, "preview")
  ).toThrow();
});

test("the Worker database secret must identify the selected Supabase project", () => {
  expect(
    databaseMatchesProject(`postgresql://postgres:example@db.${previewRef}.supabase.co:5432/postgres`, previewRef)
  ).toBe(true);
  expect(
    databaseMatchesProject(
      `postgresql://postgres.${previewRef}:example@aws-0-us-east-1.pooler.supabase.com:6543/postgres`,
      previewRef
    )
  ).toBe(true);
  expect(
    databaseMatchesProject(
      `postgresql://postgres.${productionRef}:example@aws-0-us-east-1.pooler.supabase.com:6543/postgres`,
      previewRef
    )
  ).toBe(false);
  expect(databaseMatchesProject(`https://db.${previewRef}.supabase.co`, previewRef)).toBe(false);
  expect(databaseMatchesProject("not-a-url", previewRef)).toBe(false);
});
