import { readFileSync } from "node:fs";
import { expect, test } from "vite-plus/test";
import { emailCode } from "./otp-email.ts";

const config = readFileSync(new URL("../supabase/config.toml", import.meta.url), "utf8");
const template = readFileSync(new URL("../supabase/templates/otp.html", import.meta.url), "utf8");

function section(name: string) {
  return config.split(`[${name}]`)[1]?.split("\n[")[0] ?? "";
}

test.each(["confirmation", "magic_link"])("%s sends a code without revealing it in the subject", (kind) => {
  const settings = section(`auth.email.template.${kind}`);
  expect(settings).toMatch(/^subject = "Your Passo Hours verification code"$/m);
  expect(settings).toContain('content_path = "./supabase/templates/otp.html"');
});

test("one uninterrupted code survives text extraction with its leading zero", () => {
  const code = "042681";
  expect(section("auth.email")).toMatch(/^otp_length = 6$/m);
  expect(section("auth.email")).toMatch(/^otp_expiry = 600$/m);

  const rendered = template.replace("{{ .Token }}", code);
  expect(rendered).not.toContain("{{");
  expect(rendered).toMatch(/<\/h1>[\s\S]*<strong\b[^>]*>\d{6}<\/strong\s*>/);
  const text = rendered
    .replace(/<head>[\s\S]*?<\/head>/i, "")
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ");
  expect(text.match(/\b\d{6}\b/g)).toEqual([code]);
  expect(text).toMatch(/Passo Hours.*sign-in code.*\d{6}.*10 minutes/i);
});

test("sign-in email has no links, remote assets or interactive widgets", () => {
  expect(template).not.toMatch(
    /<(?:a|button|form|iframe|img|input|link|script)\b|\b(?:href|src|on\w+)\s*=|url\s*\(|@import/i
  );
  expect(template).not.toMatch(/<table\b(?![^>]*role="presentation")/i);
});

test("the browser journey can read the delivered HTML when Mailpit has no plain-text code", () => {
  const HTML = template.replace("{{ .Token }}", "042681");
  expect(emailCode({ HTML, Text: "" })).toBe("042681");
  expect(emailCode({ HTML, Text: "Your sign-in code" })).toBe("042681");
  expect(emailCode({ Text: "Sign-in code 042681" })).toBe("042681");
  expect(emailCode({ HTML: '<strong style="color: #123456">Missing</strong>' })).toBeUndefined();
  expect(emailCode({ HTML: "<strong>1234567</strong>" })).toBeUndefined();
});
