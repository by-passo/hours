# CI and deployment

The intended promotion path is a feature branch → pull request → `main` (**preview**) → pull request from `main` → `production` (**production**). GitHub Actions deploys only after validation succeeds. No repository branch, GitHub setting, Cloudflare Worker, DNS record or hosted Supabase project is created by adding these files.

| Workflow                | Trigger                        | Behavior                                                                                                              |
| ----------------------- | ------------------------------ | --------------------------------------------------------------------------------------------------------------------- |
| Pull Request Validation | PR into `main` or `production` | Runs the reusable checks with non-secret placeholder configuration. It does not deploy or receive deployment secrets. |
| Deploy Preview          | Push to `main`                 | Runs validation only until a preview backend is configured. Then validates, migrates and deploys preview.             |
| Deploy Production       | Push to `production`           | Runs the checks with production public configuration, then migrates and deploys production.                           |

Validation runs formatting, lint and types; unit and service tests; the local Supabase/Chromium cross-app journey and focused browser checks; and the web and extension builds. The built Worker and web assets also run locally in Chromium with a synthetic unauthenticated API check. A single **All checks** job fails unless every validation job succeeds.

**Before preview setup:** When all three `PREVIEW_SUPABASE_*` variables are unset, `main` runs the same checks as a PR, even if `PREVIEW_DOMAIN` is set. The run summary says **Preview not deployed** and lists the missing settings. This build uses test values, never uploads a release artifact and cannot run migrations or deploy. Once any preview backend variable is set, the domain and all three variables are required. `production` always requires its real settings. Missing credentials, mismatched projects and failed checks block release.

For a branch release, the target-specific web and Worker build is uploaded with its commit, public build configuration and file checksums. The release verifies these before applying migrations and deploys the verified Worker bundle and web assets without rebuilding them. This is not a hosted integration test: hosted Auth, email, DNS, database connectivity, MCP and portal behavior still require a separately approved rehearsal.

## Required GitHub setup

1. Create the `preview` and `production` GitHub environments. Restrict each to its corresponding branch (`main` or `production`), respectively. Their secrets must be independent. Environment reviewer approvals are optional; the intended routine path is automatic after protected-branch validation.
2. Configure GitHub branch rules for **both** `main` and `production`: require a pull request, require the PR's **All checks** status, block direct pushes and force pushes, and apply the rules to administrators where appropriate. Workflow files alone cannot enforce these settings. After the first PR, use the exact check name GitHub displays for the reusable **All checks** job.
3. Create two dedicated Supabase projects and two distinct hostnames in a Cloudflare-managed zone. Complete the [hosted sign-in setup](#hosted-sign-in) in each environment before its first release.
4. Under **Settings → Secrets and variables → Actions → Variables**, add the following **repository variables** (not secrets). Both environments' domain, project reference and URL must be present even for a preview release so the isolation check can compare them. Current validation supports standard `https://<project-ref>.supabase.co` URLs, not Supabase custom API domains.

| Variable                                                                                               | Purpose                                                                                                                   |
| ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------- |
| `PREVIEW_DOMAIN`, `PRODUCTION_DOMAIN`                                                                  | Different bare hostnames in a Cloudflare zone.                                                                            |
| `PREVIEW_SUPABASE_PROJECT_REF`, `PRODUCTION_SUPABASE_PROJECT_REF`                                      | Different Supabase project references, each 20 lowercase letters.                                                         |
| `PREVIEW_SUPABASE_URL`, `PRODUCTION_SUPABASE_URL`                                                      | HTTPS API origin matching each respective project reference.                                                              |
| `PREVIEW_SUPABASE_PUBLISHABLE_KEY`, `PRODUCTION_SUPABASE_PUBLISHABLE_KEY`                              | Public browser keys, beginning with `sb_publishable_`.                                                                    |
| `CLOUDFLARE_ACCOUNT_ID`                                                                                | Cloudflare account containing the Workers and zone.                                                                       |
| `PREVIEW_UMAMI_URL`, `PREVIEW_UMAMI_WEBSITE_ID`, `PRODUCTION_UMAMI_URL`, `PRODUCTION_UMAMI_WEBSITE_ID` | Optional public analytics configuration. Analytics remains opt-in; leave both values empty for a target until configured. |
| `PREVIEW_MCP_CLIENTS`, `PRODUCTION_MCP_CLIENTS`                                                        | Optional JSON maps of public MCP client IDs to exact HTTPS callback URLs; defaults to `{}`.                               |

5. Under **Settings → Environments**, enter these four **environment secrets** twice: once in `preview` and once in `production`. Use the same unprefixed names with each target's own values. Don’t use repository-wide secrets, `VITE_` variables or committed files.

| Secret                  | Source and use                                                                                                                                             |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`          | Supabase → Connect. Supply the project's Postgres credentials via direct host or pooler URL. Only the release step reads this URL to provision Hyperdrive. |
| `SUPABASE_ACCESS_TOKEN` | Supabase account access token for CLI project access and migrations. Not an API publishable key or service-role key.                                       |
| `SUPABASE_DB_PASSWORD`  | Database password for the target Supabase project, used by the CLI.                                                                                        |
| `CLOUDFLARE_API_TOKEN`  | Token scoped to the intended Cloudflare account and zone with Worker deployment and custom-domain permissions.                                             |

Add **Account → Hyperdrive → Edit** to the deployment token. Upload the verified Supabase root CA to Cloudflare as a CA certificate and set the repository variable `SUPABASE_CA_ID` to its ID. The Worker connection must own the private `hours` schema and be able to handle the account-deletion transaction. Use a dedicated Hours project, not an Auth project shared with other apps.

The workflows map the repository variables to the corresponding build and Worker settings. Do not configure separate `VITE_*` values in GitHub. For the optional Umami integration, use `https://analytics.passo.works` and a public website ID; leave preview analytics off or use its own website ID. `MCP_CLIENTS` is for applications connecting to **Passo Hours**, not for connecting an agent to Notion.

The release checks database and Auth project identity and environment isolation before migrations. Deployment creates or validates `passo-hours-<target>` in Hyperdrive, using the direct project host with `verify-full` and no query caching so revocations are immediate. The zero IDs in `wrangler.jsonc` are for offline validation only. Wrangler receives the verified binding ID, not the database URL. Rotate Hyperdrive credentials alongside the GitHub secrets when changing a database password. Verify that a synthetic invalid bearer posted to `/api/portal` returns 401, not 500, before promotion.

## Hosted routes

Production allows indexing for `/`, `/privacy` and `/privacy/pt-br`. Check the initial HTML, canonical URLs, language links and response headers before promotion. HTML carries `no-transform` to prevent automatic script injection. The privacy pages work without a session or JavaScript. Set the public policy URL to `https://hours.passo.works/privacy` in [Google Auth Platform branding](https://developers.google.com/identity/protocols/oauth2/production-readiness/policy-compliance) after verifying production.

The [landing page](../apps/web/landing.html) has no analytics. It stays open for everyone. The link to `/tracker` reads **Sign in** for visitors and **Open tracker** when a session is present. The tracker checks access. Preview, the application, callbacks, APIs and client portals keep `noindex`. Access still depends on the Supabase signup policy and server authorization. A coming soon page does not close registration.

## Chrome side panel

After a successful production web deployment, [the production workflow](../.github/workflows/deploy-production.yml) runs WXT with `WXT_WORKSPACE_URL=https://<PRODUCTION_DOMAIN>`. The manifest version appends the production workflow run number to the three-part version in `apps/extension/package.json`. Reruns keep the same number. Keep the base version monotonic and review numbering before the run counter exceeds 65,535.

The [package check](../deploy/extension-release.ts) verifies the origin and Manifest V3 permissions. It compares shipped files, including shared code and icons, against the digest on the latest annotated `chrome-v*` tag. It ignores ZIP timestamps and the generated manifest version. Unchanged builds skip release. Changed builds save a ZIP in the Actions artifacts for 90 days. Tagging requires `contents: write` in the production extension job. A tag records a packaged version and does not imply store approval.

1. Keep `CHROME_STORE_ENABLED` unset for the first release. [Register with Chrome](https://developer.chrome.com/docs/webstore/register), review the packaged side panel and complete the first listing manually with the latest ZIP. Supply listing assets, required privacy disclosures and review instructions before submitting. The web release and portal work independently of Chrome.
2. For automatic updates, enable the Chrome Web Store API and [link a dedicated service account](https://developer.chrome.com/docs/webstore/service-accounts) to the publisher. In the GitHub `production` environment set variables `CHROME_PUBLISHER_ID`, `CHROME_EXTENSION_ID` and secrets `CHROME_SERVICE_ACCOUNT_CLIENT_EMAIL`, `CHROME_SERVICE_ACCOUNT_PRIVATE_KEY`. Keep these out of the web build and separate from web sign-in credentials.
3. Set the environment variable `CHROME_STORE_ENABLED=true` after the first listing is ready. Subsequent changes use [WXT submit](https://wxt.dev/guide/essentials/publishing.html) with Chrome Web Store API v2 for review and publication on approval. Pending reviews are never cancelled automatically. On failure, inspect the dashboard before retrying. The release tag is written only after the enabled submission succeeds. A failed extension job leaves the deployed web app in place.

## Operational boundaries

- GitHub Actions is the normal release path. The local `pnpm run deploy --env preview --dry-run` command is for packaging checks with placeholder public inputs; it does not deploy. Real deployment through the CLI is a recovery action requiring explicit target approval.
- Releases are serialized per environment. Auth configuration and migrations run before the Worker. A later failure can leave Auth settings or the database ahead of the app. Inspect the run before applying a forward fix.
- Configure and test database backups and an independent restore before relying on real billing records. The [user-facing JSON restore](../README.md#export-and-restore-a-workspace) transfers workspace records, not the database or Auth accounts.
- The preview application still needs appropriate access controls and non-production data. The local development owner has no sign-in and must never be exposed to a network or treated as a private account.
- Create and protect remote branches, enter variables and secrets, authorize the first preview and production releases, and verify hosted behavior separately. None of those external setup steps has been performed by this repository change.

## Hosted sign-in

The deployment token needs **Read and write** for **Auth config** and **Project settings** in addition to its CLI permissions. When the settings already match and no Google credentials are supplied, the release skips the update.

1. Set up [custom SMTP](https://supabase.com/docs/guides/auth/auth-smtp) in the selected project's Auth settings. New Free projects [require a custom sender for template changes](https://supabase.com/docs/guides/auth/auth-email-templates). For [Resend](https://resend.com/docs/send-with-supabase-smtp), use a separate sending-only key scoped to a verified domain, port `465` on `smtp.resend.com`, username `resend`, and sender name **Passo Hours**. Store the key as the SMTP password in Supabase. Review the project's email limit and signup policy. Releases leave both unchanged.
2. Use [separate Google Cloud projects](https://developers.google.com/identity/protocols/oauth2/production-readiness/policy-compliance) for preview and production. Create a [web OAuth client](https://supabase.com/docs/guides/auth/social-sign-in/auth-google) with the target's HTTPS origin as its JavaScript origin and `https://<project-ref>.supabase.co/auth/v1/callback` as its redirect URI. Request only `openid`, email and profile. Keep preview in testing and add the intended testers.
3. Enable Google and enter that client's ID and secret in Supabase Auth. Alternatively, set **both** `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` in the matching GitHub environment. Only the release job reads them. Leaving both unset preserves a dashboard-managed client. A partial pair fails validation. Disabled Google sign-in generates a warning for preview and stops a production release.

After target and artifact validation, [the Auth step](../deploy/supabase-auth.ts) sets the Site URL to `https://<domain>` and replaces the redirect list with `https://<domain>/auth/callback`. This is where Supabase returns the browser after Google sign-in. The app keeps the original page in the same tab and exchanges the code using PKCE. The step requires email confirmation and installs [one template](../supabase/templates/otp.html) for first and returning sign-ins. It reads the settings back before migrations. Avoid pushing the local `supabase/config.toml` to a hosted project because it contains a loopback Site URL.

For each approved release, verify Google returns to the initiating environment. Use an approved test mailbox for a first sign-in and again after signing out. Each email should have one six-digit code, no sign-in link and a ten-minute expiry. Verify both codes in the app. Review [token permissions](https://supabase.com/docs/guides/platform/personal-access-tokens) if Auth configuration fails with HTTP 403.
