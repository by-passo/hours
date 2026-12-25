import { readFileSync } from "node:fs";
import { authCallbackPath } from "../packages/contracts/auth.ts";

type Credentials = { token: string; clientId?: string; clientSecret?: string };

export async function configureAuth(
  { project, domain }: { project: string; domain: string },
  { token, clientId, clientSecret }: Credentials,
  request: typeof fetch
) {
  if (!token) throw new Error("Configure SUPABASE_ACCESS_TOKEN for this environment.");
  if (!!clientId !== !!clientSecret) throw new Error("Set both GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET.");
  if (clientId && !/^[\w-]+\.apps\.googleusercontent\.com$/.test(clientId))
    throw new Error("Expected a Google web application client ID.");
  const origin = `https://${domain}`;
  const template = readFileSync(new URL("../supabase/templates/otp.html", import.meta.url), "utf8");
  const subject = "Your Passo Hours verification code";
  // A full CLI config push would also publish loopback defaults and change unrelated services.
  const settings = {
    site_url: origin,
    uri_allow_list: origin + authCallbackPath,
    external_email_enabled: true,
    mailer_autoconfirm: false,
    mailer_otp_length: 6,
    mailer_otp_exp: 600,
    mailer_subjects_confirmation: subject,
    mailer_subjects_magic_link: subject,
    mailer_templates_confirmation_content: template,
    mailer_templates_magic_link_content: template,
    ...(clientId ? { external_google_enabled: true, external_google_client_id: clientId } : {})
  };
  async function config(method: "PATCH" | "GET") {
    const result = await request(`https://api.supabase.com/v1/projects/${project}/config/auth`, {
      method,
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      redirect: "error",
      signal: AbortSignal.timeout(30_000),
      body:
        method === "PATCH"
          ? JSON.stringify({ ...settings, external_google_secret: clientSecret || undefined })
          : undefined
    });
    // Even errors and validation diagnostics can contain provider secrets.
    if (result.status === 400 && (await result.text()).includes("entitlement_required"))
      throw new Error("Configure a custom SMTP sender in Supabase Auth before publishing the sign-in emails.");
    if (!result.ok) throw new Error(`Supabase Auth ${method} failed (${result.status}).`);
    return result;
  }
  const read = async () => (await (await config("GET")).json()) as Record<string, unknown>;
  let saved = await read();
  // A dashboard-managed client needs no rewrite. A supplied secret can be a rotation and is never read back.
  if (clientSecret || Object.entries(settings).some(([key, value]) => saved[key] !== value)) {
    await config("PATCH");
    saved = await read();
  }
  for (const [key, value] of Object.entries(settings)) {
    if (saved[key] !== value) throw new Error(`Supabase Auth did not save ${key}.`);
  }
  return saved.external_google_enabled === true;
}
