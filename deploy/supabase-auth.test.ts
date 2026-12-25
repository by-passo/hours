import { readFileSync } from "node:fs";
import { expect, test } from "vite-plus/test";
import { configureAuth } from "./supabase-auth.ts";

const template = readFileSync(new URL("../supabase/templates/otp.html", import.meta.url), "utf8");
const preview = { domain: "hours-preview.example", project: "abcdefghijklmnopqrst" };
const production = { domain: "hours.example", project: "uvwxyzabcdefghijklmn" };
const credentials = { token: "test-access" };

function patch(body: RequestInit["body"]) {
  if (typeof body !== "string") throw new Error("Expected a JSON patch.");
  return JSON.parse(body) as Record<string, unknown>;
}

test.each([preview, production])("apply and verify the sign-in contract for $domain", async (target) => {
  const calls: string[] = [];
  let saved = {};
  const google = await configureAuth(target, credentials, async (url, init) => {
    expect(url).toBe(`https://api.supabase.com/v1/projects/${target.project}/config/auth`);
    expect(init?.redirect).toBe("error");
    expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer test-access");
    calls.push(init!.method!);
    if (init?.method === "PATCH") saved = patch(init.body);
    return Response.json({ external_google_enabled: true, smtp_host: "keep", ...saved });
  });
  expect(google).toBe(true);
  expect(calls).toEqual(["GET", "PATCH", "GET"]);
  await configureAuth(target, credentials, async (_, init) => {
    expect(init?.method).toBe("GET");
    return Response.json({ ...saved, external_google_enabled: true });
  });
  expect(saved).toEqual({
    site_url: `https://${target.domain}`,
    uri_allow_list: `https://${target.domain}/auth/callback`,
    external_email_enabled: true,
    mailer_autoconfirm: false,
    mailer_otp_length: 6,
    mailer_otp_exp: 600,
    mailer_subjects_confirmation: "Your Passo Hours verification code",
    mailer_subjects_magic_link: "Your Passo Hours verification code",
    mailer_templates_confirmation_content: template,
    mailer_templates_magic_link_content: template
  });
});

test("configure Google only with a complete credential pair and never echo API responses", async () => {
  const clientId = "123-hours.apps.googleusercontent.com";
  const google = { ...credentials, clientId, clientSecret: "fixture" };
  await expect(
    configureAuth(preview, { ...credentials, clientId }, async () => {
      throw new Error("Unexpected network request");
    })
  ).rejects.toThrow(/both/i);
  await expect(
    configureAuth(preview, google, async (_, init) => {
      if (init?.method === "GET") return Response.json({});
      expect(patch(init?.body)).toMatchObject({
        external_google_enabled: true,
        external_google_client_id: clientId,
        external_google_secret: "fixture"
      });
      return Response.json({ message: "sensitive error" }, { status: 403 });
    })
  ).rejects.toThrow(/^Supabase Auth PATCH failed \(403\)\.$/);
});

test("detect a hosted project that still sends default links or has Google disabled", async () => {
  let saved = {};
  const send: typeof fetch = async (_, init) => {
    if (init?.method === "PATCH") saved = patch(init.body);
    return Response.json({ ...saved, external_google_enabled: false });
  };
  expect(await configureAuth(preview, credentials, send)).toBe(false);
  await expect(
    configureAuth(preview, credentials, async () =>
      Response.json({ ...saved, mailer_templates_magic_link_content: "{{ .ConfirmationURL }}" })
    )
  ).rejects.toThrow(/mailer_templates_magic_link_content/);
});

test("explain the hosted template restriction without logging the provider response", async () => {
  await expect(
    configureAuth(preview, credentials, async () =>
      Response.json({ code: "entitlement_required", message: "private" }, { status: 400 })
    )
  ).rejects.toThrow(/^Configure a custom SMTP sender in Supabase Auth before publishing the sign-in emails\.$/);
});
